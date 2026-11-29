using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The workspace composes no slide video: no service is chosen for it (`notSet`: connect Shotstack with `PUT .../assistant/providers/shotstack`, then choose it with `PUT .../assistant/models/composition`), or the chosen service's key can no longer be read (`keyUnreadable`: connect it again with its key). Nothing was asked or counted.
/// </summary>
[Serializable]
public record CompositionUnavailableEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `CompositionUnavailable`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required CompositionUnavailableEncodedTag Tag { get; set; }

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
    /// `notSet`: no service is chosen for slide videos. `keyUnreadable`: the chosen service's key can no longer be read; connect it again with its key.
    /// </summary>
    [JsonPropertyName("reason")]
    public required CompositionUnavailableEncodedReason Reason { get; set; }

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
