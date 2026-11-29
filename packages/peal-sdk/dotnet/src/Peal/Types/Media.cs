using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An image, a video, a document (a PDF) or an audio file of the workspace's media library.
/// </summary>
[Serializable]
public record Media : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether AI made the file: an image, a video or a voice-over the writing assistant made, or a slide video made of such a file. The file is stored as the provider gave it, and Peal sets no platform's AI label on its own: set it in the post's options (YouTube `containsSyntheticMedia`, TikTok `aiGenerated`, X `madeWithAi`).
    /// </summary>
    [JsonPropertyName("aiGenerated")]
    public required bool AiGenerated { get; set; }

    /// <summary>
    /// What the file shows, for people who cannot see it, or null when it has no description.
    /// </summary>
    [JsonPropertyName("altText")]
    public string? AltText { get; set; }

    /// <summary>
    /// The file's size, in bytes.
    /// </summary>
    [JsonPropertyName("byteSize")]
    public required long ByteSize { get; set; }

    /// <summary>
    /// A video's codec, or an audio file's, as ffprobe names it (`h264`, `hevc`, `mp3`). Null until the file is probed, and for images and documents.
    /// </summary>
    [JsonPropertyName("codec")]
    public string? Codec { get; set; }

    /// <summary>
    /// The file's content type.
    /// </summary>
    [JsonPropertyName("contentType")]
    public required MediaContentType ContentType { get; set; }

    /// <summary>
    /// When the media was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// An image's or a video's width and height as displayed. Null until the file is probed, and for documents and audio.
    /// </summary>
    [JsonPropertyName("dimensions")]
    public MediaDimensions? Dimensions { get; set; }

    /// <summary>
    /// A video's or an audio file's duration, in milliseconds. Null until the file is probed, and for images and documents.
    /// </summary>
    [JsonPropertyName("durationMs")]
    public int? DurationMs { get; set; }

    /// <summary>
    /// What the file was called where it came from: the name its upload gave, or the last segment of the address it was imported from. One line without control characters, 255 characters at most. Null for an image the assistant made, for an upload that gave none, and for files added before Peal kept names. Show it as text: a member wrote it.
    /// </summary>
    [JsonPropertyName("fileName")]
    public string? FileName { get; set; }

    /// <summary>
    /// The media's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// What the file is.
    /// </summary>
    [JsonPropertyName("kind")]
    public required MediaKind Kind { get; set; }

    /// <summary>
    /// How many pages a document has. Null until it is probed, when its bytes do not tell, and for other kinds.
    /// </summary>
    [JsonPropertyName("pageCount")]
    public int? PageCount { get; set; }

    /// <summary>
    /// Where the media is in its life: only `ready` media goes in posts.
    /// </summary>
    [JsonPropertyName("status")]
    public required MediaStatus Status { get; set; }

    /// <summary>
    /// When the media last changed, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("updatedAt")]
    public required DateTime UpdatedAt { get; set; }

    /// <summary>
    /// An address the file can be read from for an hour, to show it. Ask for the media again for a fresh one. Null while the file is not stored.
    /// </summary>
    [JsonPropertyName("url")]
    public string? Url { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
