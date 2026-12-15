using System.Collections.Concurrent;
using System.Text.Json;

namespace PocketFiles.NativeHost;

/// <summary>
/// Runs potentially long Windows Search requests off the Native Messaging read
/// loop so a cancelSearch message can be received while a query is executing.
/// </summary>
internal static class SearchRequestManager
{
    private static readonly ConcurrentDictionary<string, CancellationTokenSource> Active = new(StringComparer.Ordinal);

    public static bool Start(string nativeRequestId, JsonElement parameters, Action<object> sendResponse)
    {
        string searchId = ReadRequiredString(parameters, "searchId");
        if (searchId.Length > 128)
            throw new NativeHostException("invalid_request", "The search request ID is too long.");

        var cancellation = new CancellationTokenSource();
        if (!Active.TryAdd(searchId, cancellation))
        {
            cancellation.Dispose();
            return false;
        }

        _ = Task.Run(() =>
        {
            try
            {
                WindowsSearchPage result = WindowsSearchClient.Search(parameters, cancellation.Token);
                sendResponse(new { id = nativeRequestId, ok = true, result });
            }
            catch (OperationCanceledException)
            {
                sendResponse(new
                {
                    id = nativeRequestId,
                    ok = false,
                    error = new { code = "cancelled", message = "The search was cancelled." }
                });
            }
            catch (NativeHostException ex)
            {
                sendResponse(new
                {
                    id = nativeRequestId,
                    ok = false,
                    error = new { code = ex.Code, message = ex.Message }
                });
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"PocketFiles Windows Search request failed: {ex}");
                sendResponse(new
                {
                    id = nativeRequestId,
                    ok = false,
                    error = new { code = "windows_search_failed", message = "Windows Search could not complete this query." }
                });
            }
            finally
            {
                if (Active.TryRemove(searchId, out CancellationTokenSource? active))
                    active.Dispose();
            }
        });

        return true;
    }

    public static bool Cancel(string searchId)
    {
        if (string.IsNullOrWhiteSpace(searchId)) return false;
        if (!Active.TryGetValue(searchId, out CancellationTokenSource? cancellation)) return false;
        try
        {
            cancellation.Cancel();
            return true;
        }
        catch (ObjectDisposedException)
        {
            return false;
        }
    }

    private static string ReadRequiredString(JsonElement parameters, string name)
    {
        if (parameters.ValueKind == JsonValueKind.Object &&
            parameters.TryGetProperty(name, out JsonElement value) &&
            value.ValueKind == JsonValueKind.String &&
            !string.IsNullOrWhiteSpace(value.GetString()))
            return value.GetString()!;
        throw new NativeHostException("invalid_request", $"The '{name}' parameter is required.");
    }
}
