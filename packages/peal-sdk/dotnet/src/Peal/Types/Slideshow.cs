using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using OneOf;
using Peal.Core;

namespace Peal;

/// <summary>
/// A slide video the workspace asked for, a job the composition service runs, and where it stands.
/// </summary>
[Serializable]
public record Slideshow : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The video's aspect.
    /// </summary>
    [JsonPropertyName("aspect")]
    public required ImageAspect Aspect { get; set; }

    /// <summary>
    /// When the job was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// How long the video lasts, in seconds: the slides' length in all, or, for an edit, the latest end of its clips.
    /// </summary>
    [JsonPropertyName("durationSeconds")]
    public required OneOf<double, NonFiniteNumber> DurationSeconds { get; set; }

    /// <summary>
    /// When it ended, in UTC (ISO 8601). Null until it `succeeded` or `failed`.
    /// </summary>
    [JsonPropertyName("finishedAt")]
    public DateTime? FinishedAt { get; set; }

    /// <summary>
    /// The job's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The ids of the slides' images, in the order they show. For an edit, every library file it names, images or not.
    /// </summary>
    [JsonPropertyName("imageMediaIds")]
    public IEnumerable<string> ImageMediaIds { get; set; } = new List<string>();

    /// <summary>
    /// The id of the video in the media library. Null until it `succeeded`.
    /// </summary>
    [JsonPropertyName("mediaId")]
    public string? MediaId { get; set; }

    /// <summary>
    /// Why it failed. Null unless it `failed`.
    /// </summary>
    [JsonPropertyName("reason")]
    public SlideshowFailureReason? Reason { get; set; }

    /// <summary>
    /// Whether the service's sandbox composed it, which watermarks every video.
    /// </summary>
    [JsonPropertyName("sandbox")]
    public required bool Sandbox { get; set; }

    /// <summary>
    /// When the service was asked, in UTC (ISO 8601). Null while it is `queued`.
    /// </summary>
    [JsonPropertyName("startedAt")]
    public DateTime? StartedAt { get; set; }

    /// <summary>
    /// Where the job stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required SlideshowStatus Status { get; set; }

    /// <summary>
    /// The id of the voice-over it plays. Null when it has none.
    /// </summary>
    [JsonPropertyName("voiceoverMediaId")]
    public string? VoiceoverMediaId { get; set; }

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
