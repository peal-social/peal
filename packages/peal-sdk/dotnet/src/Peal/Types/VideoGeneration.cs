using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A video the workspace asked its video provider for, and where it stands: a durable job, which ends with a file of the media library or a reason.
/// </summary>
[Serializable]
public record VideoGeneration : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The video's shape, as asked.
    /// </summary>
    [JsonPropertyName("aspect")]
    public required ImageAspect Aspect { get; set; }

    /// <summary>
    /// When the video was asked for, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The length asked for, in seconds, or null when the provider picks.
    /// </summary>
    [JsonPropertyName("durationSeconds")]
    public int? DurationSeconds { get; set; }

    /// <summary>
    /// When it ended, in UTC (ISO 8601), once `succeeded` or `failed`; null before.
    /// </summary>
    [JsonPropertyName("finishedAt")]
    public DateTime? FinishedAt { get; set; }

    /// <summary>
    /// The video job's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The id of the image of the media library it started from, or null.
    /// </summary>
    [JsonPropertyName("imageMediaId")]
    public string? ImageMediaId { get; set; }

    /// <summary>
    /// The id of the video in the media library, once `succeeded`; null before, and when it failed.
    /// </summary>
    [JsonPropertyName("mediaId")]
    public string? MediaId { get; set; }

    /// <summary>
    /// Why it failed, once `failed`; null otherwise.
    /// </summary>
    [JsonPropertyName("reason")]
    public VideoFailureReason? Reason { get; set; }

    /// <summary>
    /// When the provider was asked, in UTC (ISO 8601), once `running`; null while `queued`.
    /// </summary>
    [JsonPropertyName("startedAt")]
    public DateTime? StartedAt { get; set; }

    /// <summary>
    /// Where the video stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required VideoGenerationStatus Status { get; set; }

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
