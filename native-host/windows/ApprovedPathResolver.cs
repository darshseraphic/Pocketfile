namespace PocketFiles.NativeHost;

/// <summary>
/// Resolves extension-supplied paths only beneath a user-approved root.
/// Child reparse points are intentionally not traversed by native operations.
/// </summary>
internal static class ApprovedPathResolver
{
    public static string ResolveDirectory(RootEntry root, string? relativePath = null)
        => Resolve(root, relativePath, ExpectedKind.Directory, allowRoot: true);

    public static string ResolveFile(RootEntry root, string relativePath)
        => Resolve(root, relativePath, ExpectedKind.File, allowRoot: false);

    public static string ResolveAny(RootEntry root, string relativePath)
        => Resolve(root, relativePath, ExpectedKind.Any, allowRoot: false);

    public static bool IsWithinRoot(string root, string candidate)
    {
        string normalizedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        string normalizedCandidate = Path.TrimEndingDirectorySeparator(Path.GetFullPath(candidate));
        if (string.Equals(normalizedRoot, normalizedCandidate, StringComparison.OrdinalIgnoreCase)) return true;
        string prefix = Path.EndsInDirectorySeparator(normalizedRoot)
            ? normalizedRoot
            : normalizedRoot + Path.DirectorySeparatorChar;
        return normalizedCandidate.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }

    private static string Resolve(RootEntry root, string? relativePath, ExpectedKind expected, bool allowRoot)
    {
        string rootPath = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root.Path));
        if (!Directory.Exists(rootPath))
            throw new NativeHostException("root_unavailable", "The registered folder is not currently available.");

        if (string.IsNullOrWhiteSpace(relativePath))
        {
            if (!allowRoot || expected == ExpectedKind.File)
                throw new NativeHostException("invalid_relative_path", "A path relative to the approved folder is required.");
            return rootPath;
        }

        string normalized = relativePath.Replace('\\', '/');
        if (Path.IsPathRooted(relativePath) || normalized.StartsWith("/", StringComparison.Ordinal) || normalized.Contains(':') || normalized.Contains('\0'))
            throw new NativeHostException("invalid_relative_path", "Only safe paths relative to the approved folder are accepted.");

        string[] segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0)
            throw new NativeHostException("invalid_relative_path", "A relative item path is required.");

        string current = rootPath;
        for (int index = 0; index < segments.Length; index++)
        {
            string segment = segments[index];
            if (segment is "." or ".." || segment.EndsWith(' ') || segment.EndsWith('.') ||
                segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                throw new NativeHostException("invalid_relative_path", "The requested path contains an invalid Windows path segment.");

            current = Path.GetFullPath(Path.Combine(current, segment));
            if (!IsWithinRoot(rootPath, current))
                throw new NativeHostException("path_outside_root", "The requested path is outside the approved folder.");

            FileAttributes attributes;
            try
            {
                attributes = File.GetAttributes(current);
            }
            catch (UnauthorizedAccessException)
            {
                throw new NativeHostException("access_denied", "Windows denied access to this item.");
            }
            catch (FileNotFoundException)
            {
                throw new NativeHostException("item_not_found", "The requested item no longer exists.");
            }
            catch (DirectoryNotFoundException)
            {
                throw new NativeHostException("item_not_found", "The requested item no longer exists.");
            }
            catch (IOException)
            {
                throw new NativeHostException("item_unavailable", "Windows could not access the requested item.");
            }

            if ((attributes & FileAttributes.ReparsePoint) != 0)
                throw new NativeHostException("linked_item_blocked", "PocketFiles will not follow symbolic links, junctions, or other reparse points inside an approved folder.");

            bool isDirectory = (attributes & FileAttributes.Directory) != 0;
            bool isLast = index == segments.Length - 1;
            if (!isLast && !isDirectory)
                throw new NativeHostException("not_a_directory", "A parent path segment is not a folder.");
            if (isLast && expected == ExpectedKind.Directory && !isDirectory)
                throw new NativeHostException("not_a_directory", "The requested item is not a folder.");
            if (isLast && expected == ExpectedKind.File && isDirectory)
                throw new NativeHostException("not_a_file", "The requested item is a folder, not a file.");
        }

        return current;
    }

    private enum ExpectedKind { Any, File, Directory }
}
