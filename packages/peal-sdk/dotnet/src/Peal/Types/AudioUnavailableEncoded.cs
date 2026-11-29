using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The workspace makes no voice-over (`capability` `speech`) or no transcript (`transcription`): no provider and model are chosen for it (`notSet`: `PUT .../assistant/models/{capability}`), or the chosen provider's key can no longer be read (`keyUnreadable`: connect the provider again with its key). Nothing was asked or counted.
/// </summary>
[Serializable]
public record AudioUnavailableEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `AudioUnavailable`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required AudioUnavailableEncodedTag Tag { get; set; }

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
    /// `speech` for voice-overs, `transcription` for transcripts.
    /// </summary>
    [JsonPropertyName("capability")]
    public required AudioUnavailableEncodedCapability Capability { get; set; }

    /// <summary>
    /// `notSet`: no provider and model are chosen for `capability`. `keyUnreadable`: the chosen provider's key can no longer be read; connect the provider again with its key.
    /// </summary>
    [JsonPropertyName("reason")]
    public required AudioUnavailableEncodedReason Reason { get; set; }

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
