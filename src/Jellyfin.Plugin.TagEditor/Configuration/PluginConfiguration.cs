using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.TagEditor.Configuration;

public sealed class PluginConfiguration : BasePluginConfiguration
{
    public bool EnableCombinations { get; set; } = true;
    public bool ShowSearchFilters { get; set; } = true;
    public bool MatchAllByDefault { get; set; } = true;
    public bool AllowSavedSearches { get; set; } = true;
    public int ResultsPerPage { get; set; } = 30;

    public bool EnableSmartSuggestions { get; set; } = true;
    public bool UseGenres { get; set; } = true;
    public bool UseRecentTags { get; set; } = true;
    public int SuggestionLimit { get; set; } = 6;

    public bool EnableManagement { get; set; } = true;
    public bool AllowRemoval { get; set; } = true;
    public bool AllowRename { get; set; } = true;
    public int RareThreshold { get; set; } = 2;

    public bool EnableBulk { get; set; } = true;
    public bool BulkAllowRemoval { get; set; } = true;
    public int BatchSize { get; set; } = 25;
    public int UndoDepth { get; set; } = 5;

    public bool ShowPopularTags { get; set; }
    public bool ShowFavoriteTags { get; set; }
    public bool ShowRecentTags { get; set; }
    public bool ShowTrendingTags { get; set; }
    public bool ShowRandomTags { get; set; }
    public bool ShowCounts { get; set; } = true;
    public int HomeLimit { get; set; } = 12;
    public int MinimumCount { get; set; } = 1;
    public string PopularOrder { get; set; } = "Popularity";
    public string ExcludedTags { get; set; } = string.Empty;
    public int RecentDays { get; set; } = 30;
    public int TrendingWindow { get; set; } = 25;
}
