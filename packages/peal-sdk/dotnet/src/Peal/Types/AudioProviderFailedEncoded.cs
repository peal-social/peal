using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The provider the workspace chose for voice-overs (`capability` `speech`) or transcripts (`transcription`) gave none, for `reason`. The request still counts toward the day's allowance, as the provider may have billed it. Nothing was kept.
/// </summary>
[Serializable]
public record AudioProviderFailedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `AudioProviderFailed`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required AudioProviderFailedEncodedTag Tag { get; set; }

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
    public required AudioProviderFailedEncodedCapability Capability { get; set; }

    /// <summary>
    /// Why the provider gave nothing.
    /// </summary>
    [JsonPropertyName("reason")]
    public required AudioFailureReason Reason { get; set; }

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
