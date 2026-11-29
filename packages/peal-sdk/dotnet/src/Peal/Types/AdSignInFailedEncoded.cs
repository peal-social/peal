using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A sign-in to an ad network did not come to a connection. `denied`: the person refused, or left out the permission reading needs. `expired`: the sign-in is unknown, was completed already, is older than 15 minutes or was started by someone else: start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key to encrypt the token with.
/// </summary>
[Serializable]
public record AdSignInFailedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `AdSignInFailed`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required AdSignInFailedEncodedTag Tag { get; set; }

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
    /// Why the sign-in failed. `denied`: the person refused, or left out a permission reading needs. `expired`: the sign-in is unknown, done already, older than 15 minutes or someone else's; start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key to encrypt the token with.
    /// </summary>
    [JsonPropertyName("reason")]
    public required AdSignInFailedEncodedReason Reason { get; set; }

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
