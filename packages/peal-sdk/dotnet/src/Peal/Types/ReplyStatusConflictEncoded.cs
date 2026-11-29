using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The reply is not in a state that allows this: only an unconfirmed reply is confirmed, and only a sent one, which Peal knows the address of, is taken back.
/// </summary>
[Serializable]
public record ReplyStatusConflictEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `ReplyStatusConflict`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required ReplyStatusConflictEncodedTag Tag { get; set; }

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
    /// The reply's status: `sending`, `sent`, `failed`, `unconfirmed` or `withdrawn`.
    /// </summary>
    [JsonPropertyName("status")]
    public required string Status { get; set; }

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
