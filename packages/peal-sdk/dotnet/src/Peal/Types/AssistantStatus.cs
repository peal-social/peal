using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What the writing assistant does for the workspace, who does it, and how many requests are left.
/// </summary>
[Serializable]
public record AssistantStatus : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the assistant writes for the workspace: it brought its own text provider, or the server has a language model. Clients hide the assistant otherwise.
    /// </summary>
    [JsonPropertyName("available")]
    public required bool Available { get; set; }

    /// <summary>
    /// How many requests of the server's model the workspace may send each UTC day. It bounds nothing while `source` is `workspace`. With `month`, the month's most.
    /// </summary>
    [JsonPropertyName("dailyLimit")]
    public required int DailyLimit { get; set; }

    /// <summary>
    /// Whether the assistant makes images, and on what terms.
    /// </summary>
    [JsonPropertyName("images")]
    public required AssistantImagesStatus Images { get; set; }

    /// <summary>
    /// The longest text the assistant takes, in UTF-16 code units.
    /// </summary>
    [JsonPropertyName("maxTextLength")]
    public required int MaxTextLength { get; set; }

    /// <summary>
    /// On a server that bills, the month of the server's requests; `dailyLimit`, `remaining` and `resetsAt` then tell the month. Null elsewhere, and while `source` is `workspace`.
    /// </summary>
    [JsonPropertyName("month")]
    public AssistantMonth? Month { get; set; }

    /// <summary>
    /// Why the assistant is off when the server could write, or null.
    /// </summary>
    [JsonPropertyName("reason")]
    public AssistantOffReason? Reason { get; set; }

    /// <summary>
    /// How many requests of the server's model are left today, or this month with `month`.
    /// </summary>
    [JsonPropertyName("remaining")]
    public required int Remaining { get; set; }

    /// <summary>
    /// When the count starts again, in UTC (ISO 8601): midnight UTC, or the first of next month with `month`.
    /// </summary>
    [JsonPropertyName("resetsAt")]
    public required DateTime ResetsAt { get; set; }

    /// <summary>
    /// Whether the workspace composes slide videos, and how many are left today.
    /// </summary>
    [JsonPropertyName("slideshows")]
    public required AssistantSlideshowsStatus Slideshows { get; set; }

    /// <summary>
    /// Who writes the workspace's text, or null when nobody does (`available` false).
    /// </summary>
    [JsonPropertyName("source")]
    public AssistantTextSource? Source { get; set; }

    /// <summary>
    /// Whether the workspace transcribes its audio and videos, and how many are left today.
    /// </summary>
    [JsonPropertyName("transcriptions")]
    public required AssistantTranscriptionsStatus Transcriptions { get; set; }

    /// <summary>
    /// Whether the workspace makes videos, and how many are left today.
    /// </summary>
    [JsonPropertyName("videos")]
    public required AssistantVideosStatus Videos { get; set; }

    /// <summary>
    /// Whether the workspace makes voice-overs, and how many are left today.
    /// </summary>
    [JsonPropertyName("voiceovers")]
    public required AssistantVoiceoversStatus Voiceovers { get; set; }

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
