using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Peal reads feeds at public HTTPS addresses only, without a user name or a password, on the default port, at most 2048 characters long: `reason` says what this one is not. Nothing was read.
/// </summary>
[Serializable]
public record FeedAddressRefusedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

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
    /// `notHttps`: not an HTTPS address on the default port. `credentials`: it holds a user name or a password. `malformed`: too long, or not an address. `notPublic`: its host is not on the public internet.
    /// </summary>
    [JsonPropertyName("reason")]
    public required FeedAddressRefusedEncodedReason Reason { get; set; }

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
