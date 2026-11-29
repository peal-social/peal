using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The reply says nothing, or is longer than its platform takes, counted as the platform counts. Nothing was sent.
/// </summary>
[Serializable]
public record ReplyInvalidEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `ReplyInvalid`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required ReplyInvalidEncodedTag Tag { get; set; }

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
    /// How long the text that would go out is, in `unit`; null for `empty`.
    /// </summary>
    [JsonPropertyName("length")]
    public int? Length { get; set; }

    /// <summary>
    /// The most the platform takes, in `unit`; null for `empty`.
    /// </summary>
    [JsonPropertyName("maximum")]
    public int? Maximum { get; set; }

    /// <summary>
    /// `empty`: the reply says nothing. `tooLong`: it is longer than `maximum`.
    /// </summary>
    [JsonPropertyName("reason")]
    public required ReplyInvalidEncodedReason Reason { get; set; }

    /// <summary>
    /// How the platform counts length, such as characters, graphemes or bytes; null for `empty`.
    /// </summary>
    [JsonPropertyName("unit")]
    public string? Unit { get; set; }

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
