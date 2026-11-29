using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The ad account's own spend cap, set at its network, leaves `room` once what its boosts already commit is taken off, and the boost would commit `requested`, in minor units of `currency`. Nothing was reserved or sent. The cap is raised at the network, never by Peal.
/// </summary>
[Serializable]
public record AdAccountSpendCapExceededEncoded : IJsonOnDeserialized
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
    /// The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which `requested` and `room` are counted.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// What the boost would commit, in minor units of `currency`.
    /// </summary>
    [JsonPropertyName("requested")]
    public required long Requested { get; set; }

    /// <summary>
    /// What the account's spend cap leaves once its boosts are counted, in minor units of `currency`.
    /// </summary>
    [JsonPropertyName("room")]
    public required long Room { get; set; }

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
