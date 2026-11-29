using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A value cannot be kept; `field` names it. A name is empty, too long or holds control characters; a logo is not an HTTPS URL on the default port; an accent colour is not `#RRGGBB`, or has less than 3:1 contrast against white or against `#FAFAF9`; a return origin is not an origin (scheme, host and port: HTTPS, or HTTP on this machine alone), or there are more than a partner registers; a partner key was asked for a permission only people hold. Nothing was saved.
/// </summary>
[Serializable]
public record PartnerDetailsInvalidEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `PartnerDetailsInvalid`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required PartnerDetailsInvalidEncodedTag Tag { get; set; }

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
    /// The field whose value cannot be kept.
    /// </summary>
    [JsonPropertyName("field")]
    public required PartnerDetailField Field { get; set; }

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
