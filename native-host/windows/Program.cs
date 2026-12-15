using System.Buffers.Binary;
using System.Text.Json;

namespace PocketFiles.NativeHost;

internal static class Program
{
    private const int MaxMessageBytes = 1024 * 1024;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private static readonly object OutputLock = new();

    [STAThread]
    private static void Main()
    {
        // Native Messaging reserves stdout for length-prefixed protocol frames.
        // Never write diagnostic text to stdout; use stderr for diagnostics only.
        using var input = Console.OpenStandardInput();
        using var output = Console.OpenStandardOutput();

        while (true)
        {
            byte[]? header = ReadFrameHeader(input);
            if (header is null) return;

            int length = BinaryPrimitives.ReadInt32LittleEndian(header);
            if (length <= 0 || length > MaxMessageBytes)
            {
                WriteResponse(output, new
                {
                    id = (string?)null,
                    ok = false,
                    error = new { code = "invalid_frame", message = "The message length is invalid." }
                });
                return;
            }

            byte[] payload;
            try
            {
                payload = ReadExactly(input, length);
            }
            catch (EndOfStreamException)
            {
                return;
            }

            string? requestId = null;
            try
            {
                using JsonDocument document = JsonDocument.Parse(payload);
                JsonElement request = document.RootElement;
                if (request.ValueKind != JsonValueKind.Object)
                    throw new NativeHostException("invalid_request", "A request must be a JSON object.");

                if (!request.TryGetProperty("id", out JsonElement idElement) || idElement.ValueKind != JsonValueKind.String)
                    throw new NativeHostException("invalid_request", "A request ID is required.");

                requestId = idElement.GetString();
                if (string.IsNullOrWhiteSpace(requestId) || requestId.Length > 128)
                    throw new NativeHostException("invalid_request", "The request ID is invalid.");

                if (!request.TryGetProperty("method", out JsonElement methodElement) || methodElement.ValueKind != JsonValueKind.String)
                    throw new NativeHostException("invalid_request", "A method is required.");

                string method = methodElement.GetString() ?? string.Empty;
                JsonDocument? emptyParameters = null;
                JsonElement parameters;
                if (request.TryGetProperty("params", out JsonElement paramsElement))
                {
                    parameters = paramsElement;
                }
                else
                {
                    emptyParameters = JsonDocument.Parse("{}");
                    parameters = emptyParameters.RootElement;
                }

                try
                {
                    if (string.Equals(method, "search", StringComparison.Ordinal))
                    {
                        bool started = SearchRequestManager.Start(requestId, parameters.Clone(),
                            response => WriteResponse(output, response));
                        if (!started)
                        {
                            WriteResponse(output, new
                            {
                                id = requestId,
                                ok = false,
                                error = new { code = "duplicate_search", message = "A search with this request ID is already running." }
                            });
                        }
                    }
                    else
                    {
                        object result = NativeOperations.Execute(method, parameters);
                        WriteResponse(output, new { id = requestId, ok = true, result });
                    }
                }
                finally
                {
                    emptyParameters?.Dispose();
                }
            }
            catch (NativeHostException ex)
            {
                WriteResponse(output, new
                {
                    id = requestId,
                    ok = false,
                    error = new { code = ex.Code, message = ex.Message }
                });
            }
            catch (JsonException)
            {
                WriteResponse(output, new
                {
                    id = requestId,
                    ok = false,
                    error = new { code = "invalid_json", message = "The request contains invalid JSON." }
                });
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"PocketFiles Native Host error: {ex}");
                WriteResponse(output, new
                {
                    id = requestId,
                    ok = false,
                    error = new { code = "internal_error", message = "The native host could not complete the request." }
                });
            }
        }
    }

    private static byte[]? ReadFrameHeader(Stream input)
    {
        byte[] header = new byte[4];
        int first = input.Read(header, 0, 4);
        if (first == 0) return null;
        int read = first;
        while (read < header.Length)
        {
            int next = input.Read(header, read, header.Length - read);
            if (next == 0) throw new EndOfStreamException();
            read += next;
        }
        return header;
    }

    private static byte[] ReadExactly(Stream input, int length)
    {
        byte[] payload = new byte[length];
        int read = 0;
        while (read < length)
        {
            int count = input.Read(payload, read, length - read);
            if (count == 0) throw new EndOfStreamException();
            read += count;
        }
        return payload;
    }

    internal static void WriteResponse(Stream output, object response)
    {
        byte[] payload = JsonSerializer.SerializeToUtf8Bytes(response, JsonOptions);
        if (payload.Length > MaxMessageBytes)
        {
            string? responseId = null;
            try
            {
                using JsonDocument responseDocument = JsonDocument.Parse(payload);
                if (responseDocument.RootElement.TryGetProperty("id", out JsonElement idElement) && idElement.ValueKind == JsonValueKind.String)
                    responseId = idElement.GetString();
            }
            catch (JsonException) { }
            payload = JsonSerializer.SerializeToUtf8Bytes(new
            {
                id = responseId,
                ok = false,
                error = new { code = "response_too_large", message = "The response exceeded the native messaging limit. Try a smaller result page." }
            }, JsonOptions);
        }

        lock (OutputLock)
        {
            Span<byte> header = stackalloc byte[4];
            BinaryPrimitives.WriteInt32LittleEndian(header, payload.Length);
            output.Write(header);
            output.Write(payload, 0, payload.Length);
            output.Flush();
        }
    }
}
