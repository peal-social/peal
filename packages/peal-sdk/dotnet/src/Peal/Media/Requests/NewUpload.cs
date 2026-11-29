using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewUpload
{
    /// <summary>
    /// What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong). It can also be written later.
    /// </summary>
    [JsonPropertyName("altText")]
    public string? AltText { get; set; }

    /// <summary>
    /// The file's exact size, in bytes: the signed requests take this size only. Images up to 16 MiB, videos up to 1 GiB, documents and audio up to 100 MiB (MediaTooLarge).
    /// </summary>
    [JsonPropertyName("byteSize")]
    public required long ByteSize { get; set; }

    /// <summary>
    /// The file's content type, one of `MediaContentType`'s (UnsupportedMediaType otherwise). The signed requests take this type only.
    /// </summary>
    [JsonPropertyName("contentType")]
    public required string ContentType { get; set; }

    /// <summary>
    /// What the file is called on the device it comes from, so members find it in the library. Peal keeps its last segment, without any folder, on one line without control characters, and cuts it at 255 characters.
    /// </summary>
    [JsonPropertyName("fileName")]
    public string? FileName { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
