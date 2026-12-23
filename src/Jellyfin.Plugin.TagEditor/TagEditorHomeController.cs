using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.TagEditor.Configuration;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.TagEditor;

[ApiController]
[Route("TagEditor")]
[Authorize]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class TagEditorHomeController(IUserManager users, PopularTagService service, TagService tags,
    Func<PluginConfiguration> configuration) : ControllerBase
{
    private User? Viewer => Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out var id) ? users.GetUserById(id) : null;

    [HttpGet("Settings")]
    public IActionResult GetSettings()
    {
        var c = configuration();
        return Ok(new
        {
            c.EnableCombinations, c.ShowSearchFilters, c.MatchAllByDefault, c.AllowSavedSearches, c.ResultsPerPage,
            c.EnableManagement, c.AllowRemoval, c.AllowRename, c.RareThreshold, c.EnableBulk, c.BulkAllowRemoval, c.BatchSize, c.UndoDepth,
            c.ShowPopularTags, c.ShowFavoriteTags, c.ShowRecentTags, c.ShowRandomTags, c.ShowTrendingTags, c.HomeLimit, c.ShowCounts
        });
    }

    [HttpGet("Home")]
    public IActionResult Home() => Viewer is { } user ? Ok(service.Home(user, configuration())) : Unauthorized();

    [HttpGet("PopularTags")]
    public IActionResult PopularTags() => Viewer is { } user ? Ok(service.Home(user, configuration()).Popular) : Unauthorized();

    [HttpGet("Catalog")]
    public IActionResult Catalog()
    {
        if (!configuration().EnableCombinations) return NotFound();
        return Viewer is { } user ? Ok(Items(user)) : Unauthorized();
    }

    private IEnumerable<object> Items(User user) => service.Library(user).Where(TagService.IsSupported).Select(i => new
    {
        i.Id, i.Name, i.Tags, i.ProductionYear, Type = i.GetType().Name,
        Series = (i as Episode)?.SeriesName, SeriesId = (i as Episode)?.SeriesId,
        Season = i.ParentIndexNumber, Number = i.IndexNumber
    });

    [Authorize(Policy = Policies.RequiresElevation)]
    [HttpGet("Suggestions/{id:guid}")]
    public IActionResult Suggestions(Guid id)
    {
        var c = configuration();
        if (!c.EnableSmartSuggestions) return NoContent();
        if (Viewer is not { } user) return Unauthorized();
        var items = service.Library(user);
        var item = items.FirstOrDefault(i => i.Id == id);
        if (item is null) return NotFound();
        return Ok(new { Names = PopularTagService.Suggest(items, item, c), c.UseRecentTags, c.SuggestionLimit });
    }

    // Jellyfin 10.11 changed IUserManager.Users into GetUsers(). Bind to the
    // runtime interface so the same plugin works on both sides of that change.
    // Never assume that no tags are protected if enumeration is unavailable.
    private static readonly Lazy<Func<IUserManager, IEnumerable<User>>> ReadUsers = new(() =>
        (typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)
            ?? typeof(IUserManager).GetProperty("Users")?.GetMethod
            ?? throw new NotSupportedException("Cannot read Jellyfin tag restrictions."))
        .CreateDelegate<Func<IUserManager, IEnumerable<User>>>());

    private HashSet<string> ProtectedTags() => ReadUsers.Value(users).SelectMany(u =>
        u.GetPreferenceValues<string>(PreferenceKind.AllowedTags).Concat(u.GetPreferenceValues<string>(PreferenceKind.BlockedTags)))
        .ToHashSet(StringComparer.OrdinalIgnoreCase);

    [Authorize(Policy = Policies.RequiresElevation)]
    [HttpGet("Management")]
    public IActionResult Management()
    {
        var c = configuration();
        if (!c.EnableManagement && !c.EnableBulk) return NotFound();
        if (Viewer is not { } user) return Unauthorized();
        return Ok(new { Items = Items(user), Protected = ProtectedTags() });
    }

    [Authorize(Policy = Policies.RequiresElevation)]
    [HttpPost("Batch")]
    [RequestSizeLimit(8388608)]
    public async Task<IActionResult> Batch(BatchRequest request, CancellationToken cancellationToken)
    {
        var c = configuration();
        if (!BatchRules.Enabled(request.Operation, c)) return NotFound();
        if (!BatchRules.Valid(request, c)) return BadRequest();
        var restricted = ProtectedTags();
        if (request.Items.Any(edit => BatchRules.Restricted(edit, restricted))) return BadRequest();
        var results = new List<object>();
        foreach (var edit in request.Items)
        {
            cancellationToken.ThrowIfCancellationRequested();

            try
            {
                var result = await tags.SaveAsync(edit.Id, edit.OriginalTags, edit.Tags, preserveExact: true).ConfigureAwait(false);
                results.Add(new { edit.Id, Status = result.Status.ToString() });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                results.Add(new { edit.Id, Status = "Failed" });
            }
        }
        return Ok(results);
    }
}
