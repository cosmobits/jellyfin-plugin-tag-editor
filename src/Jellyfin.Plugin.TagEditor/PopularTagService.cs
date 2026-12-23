using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.TagEditor.Configuration;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.TagEditor;

public sealed class PopularTagService(ILibraryManager libraryManager)
{
    private static readonly StringComparer IgnoreCase = StringComparer.OrdinalIgnoreCase;

    public IReadOnlyList<BaseItem> Library(User user, bool videosOnly = false, int recentPlays = 0)
    {
        var root = libraryManager.GetParentItem(null, user.Id) as Folder;
        if (root is null) return [];
        var query = new InternalItemsQuery(user)
        {
            Recursive = true,
            IncludeItemTypes = videosOnly
                ? [BaseItemKind.Movie, BaseItemKind.Video, BaseItemKind.MusicVideo, BaseItemKind.Episode]
                : [BaseItemKind.Movie, BaseItemKind.Video, BaseItemKind.MusicVideo, BaseItemKind.Episode, BaseItemKind.Series, BaseItemKind.MusicAlbum],
            EnableTotalRecordCount = false,
            DtoOptions = new DtoOptions
            {
                Fields = [ItemFields.Tags, ItemFields.Genres],
                EnableImages = false,
                EnableUserData = false
            }
        };
        if (recentPlays > 0)
        {
            query.IsPlayed = true;
            query.OrderBy = [(ItemSortBy.DatePlayed, SortOrder.Descending)];
            query.Limit = recentPlays;
        }

        return root.GetItemList(query);
    }

    private static Dictionary<string, int> Counts(IEnumerable<BaseItem> items) =>
        items.SelectMany(i => i.Tags.Where(t => !string.IsNullOrWhiteSpace(t)).Distinct(IgnoreCase))
            .GroupBy(t => t, IgnoreCase).ToDictionary(g => g.Key, g => g.Count(), IgnoreCase);

    public HomeTags Home(User user, PluginConfiguration config)
    {
        if (!(config.ShowPopularTags || config.ShowFavoriteTags || config.ShowRecentTags || config.ShowTrendingTags || config.ShowRandomTags))
            return new HomeTags([], [], [], [], []);

        var items = Library(user);
        var excluded = config.ExcludedTags.Split([',', '\n'], StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).ToHashSet(IgnoreCase);
        var counts = Counts(items).Where(p => p.Value >= config.MinimumCount && !excluded.Contains(p.Key))
            .ToDictionary(p => p.Key, p => p.Value, IgnoreCase);
        var limit = Math.Clamp(config.HomeLimit, 1, 60);
        PopularTag[] Top(Dictionary<string, int> source, string order = "Popularity")
        {
            var eligible = source.Where(p => counts.ContainsKey(p.Key) && p.Value > 0);
            var sorted = order switch
            {
                "Alphabetical" => eligible.OrderBy(p => p.Key, IgnoreCase),
                "Random" => eligible.OrderBy(_ => Random.Shared.Next()),
                _ => eligible.OrderByDescending(p => p.Value).ThenBy(p => p.Key, IgnoreCase)
            };
            return sorted.Take(limit).Select(p => new PopularTag(p.Key, counts[p.Key])).ToArray();
        }

        PopularTag[] trending = [];
        if (config.ShowTrendingTags)
        {
            var window = Math.Clamp(config.TrendingWindow, 5, 100);
            var plays = Library(user, true, window * 2);
            var previous = Counts(plays.Skip(window));
            var growth = Counts(plays.Take(window)).ToDictionary(p => p.Key, p => p.Value - previous.GetValueOrDefault(p.Key), IgnoreCase);
            trending = Top(growth);
        }

        return new HomeTags(
            config.ShowPopularTags ? Top(counts, config.PopularOrder) : [],
            config.ShowFavoriteTags ? counts.Select(p => new PopularTag(p.Key, p.Value)).OrderBy(t => t.Name, IgnoreCase).ToArray() : [],
            config.ShowRecentTags ? Top(Counts(items.Where(i => i.DateCreated >= DateTime.UtcNow.AddDays(-Math.Clamp(config.RecentDays, 1, 365))))) : [],
            trending,
            config.ShowRandomTags ? Top(counts, "Random") : []);
    }

    public static string[] Suggest(IEnumerable<BaseItem> library, BaseItem item, PluginConfiguration config)
    {
        var current = item.Tags.ToHashSet(IgnoreCase);
        var genres = item.Genres.ToHashSet(IgnoreCase);
        var scores = new Dictionary<string, int>(IgnoreCase);
        foreach (var other in library)
        {
            if (other.Id == item.Id) continue;
            var score = 3 * other.Tags.Count(current.Contains);
            if (config.UseGenres) score += other.Genres.Count(genres.Contains);
            if (score == 0) continue;
            foreach (var tag in other.Tags.Distinct(IgnoreCase))
            {
                if (!current.Contains(tag) && !string.IsNullOrWhiteSpace(tag))
                    scores[tag] = scores.GetValueOrDefault(tag) + score;
            }
        }

        return scores.OrderByDescending(p => p.Value).ThenBy(p => p.Key, IgnoreCase)
            .Take(Math.Clamp(config.SuggestionLimit, 1, 16)).Select(p => p.Key).ToArray();
    }
}

public sealed record PopularTag(string Name, int Count);
public sealed record HomeTags(PopularTag[] Popular, PopularTag[] Available, PopularTag[] Recent, PopularTag[] Trending, PopularTag[] Random);
