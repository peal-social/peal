using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The file is no audio or video (`notAudio`), is not ready yet (`notReady`: wait until it is), or is larger than a transcript takes (`tooLarge`: at most `maxBytes`). Nothing was asked or counted.
/// </summary>
[Serializable]
public record TranscriptionRejectedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `TranscriptionRejected`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required TranscriptionRejectedEncodedTag Tag { get; set; }

    /// <summary>
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    /// </summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }

    /// <summary>
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    /// </summary>
    [JsonPropertyName("requestId")]
    public string? RequestId { get; set; }

    /// <summary>
    /// The largest file a transcript is made of, in bytes.
    /// </summary>
    [JsonPropertyName("maxBytes")]
    public required int MaxBytes { get; set; }

    /// <summary>
    /// `notAudio`: the file is no audio or video. `notReady`: it is not ready yet. `tooLarge`: it is larger than `maxBytes`.
    /// </summary>
    [JsonPropertyName("reason")]
    public required TranscriptionRejectedEncodedReason Reason { get; set; }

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
