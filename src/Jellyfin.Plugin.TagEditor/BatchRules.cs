using Jellyfin.Plugin.TagEditor.Configuration;

namespace Jellyfin.Plugin.TagEditor;

public sealed record BatchEdit(Guid Id, string[] OriginalTags, string[] Tags);
public sealed record BatchRequest(string Operation, BatchEdit[] Items, string? Source, string? Target);

public static class BatchRules
{
    public static bool Enabled(string operation, PluginConfiguration c) => operation switch
    {
        "remove" => c.EnableManagement && c.AllowRemoval,
        "rename" => c.EnableManagement && c.AllowRename,
        "bulk" => c.EnableBulk,
        "undo" => (c.EnableManagement || c.EnableBulk) && c.UndoDepth > 0,
        _ => false
    };

    public static bool Restricted(BatchEdit edit, HashSet<string> restricted) =>
        !edit.OriginalTags.Where(t => restricted.Contains(t.Trim()))
            .SequenceEqual(edit.Tags.Where(t => restricted.Contains(t.Trim())), StringComparer.Ordinal);

    public static bool Valid(BatchRequest request, PluginConfiguration c)
    {
        if (request.Items is not { Length: > 0 } || request.Items.Length > Math.Clamp(c.BatchSize, 1, 100))
            return false;
        var comparer = StringComparer.OrdinalIgnoreCase;
        foreach (var edit in request.Items)
        {
            if (edit is null || edit.OriginalTags is not { Length: <= 1000 } || edit.Tags is not { Length: <= 1000 }
                || edit.OriginalTags.Any(t => t is null) || edit.Tags.Any(t => t is null || t.Length > 256)
                || (edit.Tags.Length > Math.Max(100, edit.OriginalTags.Length) && request.Operation != "undo"))
                return false;
            if (request.Operation == "bulk" && !c.BulkAllowRemoval && !edit.Tags.Take(edit.OriginalTags.Length).SequenceEqual(edit.OriginalTags))
                return false;
            if (request.Operation is "remove" or "rename")
            {
                if (string.IsNullOrWhiteSpace(request.Source) || !edit.OriginalTags.Contains(request.Source, comparer)) return false;
                var expected = edit.OriginalTags.Where(t => !comparer.Equals(t, request.Source)).ToList();
                if (request.Operation == "rename")
                {
                    if (string.IsNullOrWhiteSpace(request.Target)) return false;
                    if (!expected.Contains(request.Target, comparer)) expected.Add(request.Target);
                }
                if (!expected.SequenceEqual(edit.Tags, StringComparer.Ordinal)) return false;
            }
        }
        return true;
    }
}
