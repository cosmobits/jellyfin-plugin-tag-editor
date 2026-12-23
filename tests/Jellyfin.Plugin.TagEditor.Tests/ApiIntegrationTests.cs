using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Jellyfin.Plugin.TagEditor.Configuration;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Data;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;

namespace Jellyfin.Plugin.TagEditor.Tests;

public sealed class ApiIntegrationTests : IDisposable
{
    private readonly TestServer _server;
    private readonly HttpClient _client;
    private readonly PluginConfiguration _settings = new();
    private readonly TestMovie _item = new() { Id = Guid.NewGuid(), Name = "Film", Tags = ["Original"], Overview = "Keep this" };

    public ApiIntegrationTests()
    {
        var library = new Mock<ILibraryManager>();
        library.Setup(manager => manager.GetItemById(_item.Id)).Returns(_item);
        library.Setup(manager => manager.GetParentItem(null, It.IsAny<Guid?>())).Returns(new TestFolder(_item));
        _server = new TestServer(new WebHostBuilder()
            .ConfigureServices(services =>
            {
                services.AddSingleton(library.Object);
                var users = new Mock<IUserManager>();
                var user = new User("Viewer", "auth", "password");
                user.SetPreference(PreferenceKind.BlockedTags, ["Restricted"]);
                users.SetupGet(manager => manager.Users).Returns([user]);
                users.Setup(manager => manager.GetUserById(It.IsAny<Guid>())).Returns(user);
                services.AddSingleton(users.Object);
                services.AddSingleton<Func<PluginConfiguration>>(() => _settings);
                services.AddSingleton<PopularTagService>();
                services.AddSingleton<TagService>();
                services.AddControllers().AddApplicationPart(typeof(TagEditorController).Assembly);
                services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, TestAuthentication>("test", _ => { });
                services.AddAuthorization(options => options.AddPolicy(Policies.RequiresElevation,
                    policy => policy.RequireAuthenticatedUser().RequireClaim("admin", "true")));
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseAuthentication();
                app.UseAuthorization();
                app.UseEndpoints(endpoints => endpoints.MapControllers());
            }));
        _client = _server.CreateClient();
    }

    [Theory]
    [InlineData("", HttpStatusCode.Unauthorized)]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("admin", HttpStatusCode.OK)]
    public async Task TagsRequireAnAdministrator(string role, HttpStatusCode status)
    {
        if (role.Length > 0) _client.DefaultRequestHeaders.Add("X-Test-Role", role);
        using var response = await _client.GetAsync($"/TagEditor/Items/{_item.Id}/Tags");
        Assert.Equal(status, response.StatusCode);
        using var update = await _client.PutAsJsonAsync($"/TagEditor/Items/{_item.Id}/Tags",
            new { Tags = new[] { "New" }, OriginalTags = new[] { "Original" } });
        Assert.Equal(status, update.StatusCode);
    }

    [Fact]
    public async Task SavesOnlyTagsAndRejectsStaleEditors()
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        var url = $"/TagEditor/Items/{_item.Id}/Tags";
        using var response = await _client.PutAsJsonAsync(url,
            new { Tags = new[] { " New ", "new", "Other", " " }, OriginalTags = new[] { "Original" } });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(["New", "Other"], _item.Tags);
        Assert.Equal("Keep this", _item.Overview);
        Assert.Equal(1, _item.SaveCount);
        using var stale = await _client.PutAsJsonAsync(url,
            new { Tags = new[] { "Lost update" }, OriginalTags = new[] { "Original" } });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(["New", "Other"], _item.Tags);
        Assert.Equal(1, _item.SaveCount);
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("{\"Tags\":null,\"OriginalTags\":[]}")]
    [InlineData("{\"Tags\":[null],\"OriginalTags\":[]}")]
    public async Task InvalidPayloadDoesNotModifyItem(string json)
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        using var response = await _client.PutAsync($"/TagEditor/Items/{_item.Id}/Tags",
            new StringContent(json, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(["Original"], _item.Tags);
    }

    [Fact]
    public async Task PublicAssetsWorkWithoutAUser()
    {
        using var script = await _client.GetAsync("/TagEditor/Client.js");
        Assert.Equal(HttpStatusCode.OK, script.StatusCode);
        Assert.Contains("JellyfinTagEditor", await script.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task FailedPersistenceRestoresInMemoryTags()
    {
        _item.FailSave = true;
        var library = new Mock<ILibraryManager>();
        library.Setup(manager => manager.GetItemById(_item.Id)).Returns(_item);
        using var service = new TagService(library.Object);
        await Assert.ThrowsAsync<IOException>(() => service.SaveAsync(_item.Id, ["Original"], ["New"]));
        Assert.Equal(["Original"], _item.Tags);
    }

    [Fact]
    public async Task DirectoryRemovalIsExactAndChecksForConcurrentChanges()
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        _item.Tags = ["Sci-Fi", "Space", "Sci-Fi comedy", "Restricted"];
        var edit = new BatchEdit(_item.Id, _item.Tags, ["Space", "Sci-Fi comedy", "Restricted"]);
        var removal = new BatchRequest("remove", [edit], "sci-fi", null);
        using var response = await _client.PostAsJsonAsync("/TagEditor/Batch", removal);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(edit.Tags, _item.Tags);
        Assert.Equal("Keep this", _item.Overview);
        using var repeat = await _client.PostAsJsonAsync("/TagEditor/Batch", removal);
        Assert.Contains("Conflict", await repeat.Content.ReadAsStringAsync());
        Assert.Equal(1, _item.SaveCount);
    }

    [Fact]
    public async Task DirectoryCannotRemoveUnrelatedOrRestrictedTags()
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        _item.Tags = ["Space", "Restricted"];
        var request = new BatchRequest("remove", [new BatchEdit(_item.Id, _item.Tags, [])], "Space", null);
        using var response = await _client.PostAsJsonAsync("/TagEditor/Batch", request);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var restricted = await _client.PostAsJsonAsync("/TagEditor/Batch", request with { Operation = "bulk" });
        Assert.Equal(HttpStatusCode.BadRequest, restricted.StatusCode);
        _settings.EnableBulk = false;
        using var disabled = await _client.PostAsJsonAsync("/TagEditor/Batch", request with { Operation = "bulk" });
        Assert.Equal(HttpStatusCode.NotFound, disabled.StatusCode);
        Assert.Equal(0, _item.SaveCount);
    }

    [Fact]
    public async Task ManagementReportsProtectedTagsToAdmins()
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        using var response = await _client.GetAsync("/TagEditor/Management");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var data = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("Restricted", data.RootElement.GetProperty("protected")[0].GetString());
        Assert.Equal("Film", data.RootElement.GetProperty("items")[0].GetProperty("name").GetString());
    }

    [Fact]
    public async Task ManagementRequiresElevation()
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "viewer");
        using var response = await _client.GetAsync("/TagEditor/Management");
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var post = await _client.PostAsJsonAsync("/TagEditor/Batch", new { });
        Assert.Equal(HttpStatusCode.Forbidden, post.StatusCode);
    }

    [Fact]
    public void SmartSuggestionsUseSharedTagsBeforeGenres()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Tags = ["Space"], Genres = ["Adventure"] };
        Movie[] library = [movie, new() { Tags = ["space", "Orbit"] },
            new() { Tags = ["Action"], Genres = ["Adventure"] }, new() { Tags = ["Unrelated"] }];
        Assert.Equal(["Orbit", "Action"], PopularTagService.Suggest(library, movie, _settings));
        _settings.UseGenres = false;
        Assert.Equal(["Orbit"], PopularTagService.Suggest(library, movie, _settings));
    }

    public void Dispose()
    {
        _client.Dispose();
        _server.Dispose();
    }

    private sealed class TestFolder(Movie movie) : Folder
    {
        protected override QueryResult<BaseItem> GetItemsInternal(InternalItemsQuery query)
        {
            Assert.NotNull(query.User);
            Assert.True(query.Recursive);
            return new QueryResult<BaseItem>([movie]);
        }
    }

    [Fact]
    public async Task ViewerRowsRespectSettingsAndTagExclusions()
    {
        _client.DefaultRequestHeaders.Add("X-Test-Role", "viewer");
        _item.Tags = ["Space", "Drama", "Hidden", "space"];
        _settings.ShowPopularTags = true;
        _settings.PopularOrder = "Alphabetical";
        _settings.HomeLimit = 1;
        _settings.ShowFavoriteTags = true;
        _settings.ExcludedTags = "HIDDEN";
        var data = await _client.GetFromJsonAsync<HomeTags>("/TagEditor/Home");
        Assert.Equal("Drama", Assert.Single(data!.Popular).Name);
        Assert.Equal(2, data.Available.Length);
        Assert.All(data.Available, tag => Assert.Equal(1, tag.Count));
        Assert.Empty(data.Recent);
        _settings.EnableCombinations = false;
        using var response = await _client.GetAsync("/TagEditor/Catalog");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    private sealed class TestMovie : Movie
    {
        public int SaveCount { get; private set; }
        public bool FailSave { get; set; }

        public override Task UpdateToRepositoryAsync(ItemUpdateType updateReason, CancellationToken cancellationToken)
        {
            if (FailSave) throw new IOException("Simulated persistence failure");
            SaveCount++;
            return Task.CompletedTask;
        }
    }

    private sealed class TestAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger, UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers["X-Test-Role"].ToString();
            if (role.Length == 0) return Task.FromResult(AuthenticateResult.NoResult());
            var identity = new ClaimsIdentity([new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim("admin", (role == "admin").ToString().ToLowerInvariant())], "test");
            return Task.FromResult(AuthenticateResult.Success(new(new ClaimsPrincipal(identity), "test")));
        }
    }
}
