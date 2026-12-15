using System.Text.Json;

namespace PocketFiles.NativeHost;

internal sealed class RootEntry
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public long AddedAt { get; set; }
}

internal static class RootManager
{
    private static readonly object Sync = new();
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true
    };

    private static string StoreDirectory => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PocketFiles");
    private static string StorePath => Path.Combine(StoreDirectory, "native-roots.json");

    public static IReadOnlyList<RootEntry> List()
    {
        lock (Sync)
        {
            return LoadUnsafe()
                .OrderBy(root => root.Name, StringComparer.OrdinalIgnoreCase)
                .ThenBy(root => root.Path, StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }
    }

    public static RootEntry Get(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
            throw new NativeHostException("invalid_root", "A registered root ID is required.");

        lock (Sync)
        {
            RootEntry? root = LoadUnsafe().FirstOrDefault(item =>
                string.Equals(item.Id, id, StringComparison.OrdinalIgnoreCase));
            if (root is null)
                throw new NativeHostException("root_not_found", "That folder is no longer registered. Choose it again.");
            if (!Directory.Exists(root.Path))
                throw new NativeHostException("root_unavailable", "The registered folder is not currently available.");
            return root;
        }
    }

    public static RootEntry Register(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
            throw new NativeHostException("invalid_path", "A folder path is required.");

        string fullPath;
        try { fullPath = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path)); }
        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException)
        {
            throw new NativeHostException("invalid_path", "The selected folder path is invalid.");
        }

        if (!Directory.Exists(fullPath))
            throw new NativeHostException("folder_not_found", "The selected folder does not exist or is unavailable.");

        lock (Sync)
        {
            List<RootEntry> roots = LoadUnsafe();
            RootEntry? existing = roots.FirstOrDefault(root =>
                string.Equals(Path.TrimEndingDirectorySeparator(root.Path), fullPath, StringComparison.OrdinalIgnoreCase));
            if (existing is not null) return existing;

            var entry = new RootEntry
            {
                Id = Guid.NewGuid().ToString("N"),
                Name = new DirectoryInfo(fullPath).Name is { Length: > 0 } name ? name : fullPath,
                Path = fullPath,
                AddedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };
            roots.Add(entry);
            SaveUnsafe(roots);
            return entry;
        }
    }

    public static bool Remove(string id)
    {
        if (string.IsNullOrWhiteSpace(id)) return false;
        lock (Sync)
        {
            List<RootEntry> roots = LoadUnsafe();
            int removed = roots.RemoveAll(root => string.Equals(root.Id, id, StringComparison.OrdinalIgnoreCase));
            if (removed > 0) SaveUnsafe(roots);
            return removed > 0;
        }
    }

    private static List<RootEntry> LoadUnsafe()
    {
        try
        {
            if (!File.Exists(StorePath)) return new List<RootEntry>();
            string json = File.ReadAllText(StorePath);
            return JsonSerializer.Deserialize<List<RootEntry>>(json, JsonOptions) ?? new List<RootEntry>();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            throw new NativeHostException("root_store_unavailable", "PocketFiles could not read its saved folder list.");
        }
    }

    private static void SaveUnsafe(List<RootEntry> roots)
    {
        try
        {
            Directory.CreateDirectory(StoreDirectory);
            string temporaryPath = StorePath + ".tmp";
            File.WriteAllText(temporaryPath, JsonSerializer.Serialize(roots, JsonOptions));
            File.Move(temporaryPath, StorePath, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new NativeHostException("root_store_unavailable", "PocketFiles could not save the selected folder.");
        }
    }
}
