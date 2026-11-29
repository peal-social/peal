using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The boost would pass the monthly ceiling an owner set for the ad account: its boosts already commit `committed` in the fullest calendar month the run touches, this one would add `requested`, and the ceiling is `ceiling`, all in minor units of `currency`. Nothing was reserved or sent. An owner raises the ceiling in the web app, or the boost is made smaller; Peal never raises a ceiling on its own.
/// </summary>
[Serializable]
public record SpendCeilingExceededEncoded : IJsonOnDeserialized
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
    /// The monthly ceiling, in minor units of `currency`.
    /// </summary>
    [JsonPropertyName("ceiling")]
    public required long Ceiling { get; set; }

    /// <summary>
    /// What the account's boosts already commit in the fullest calendar month the run touches, in minor units of `currency`.
    /// </summary>
    [JsonPropertyName("committed")]
    public required long Committed { get; set; }

    /// <summary>
    /// The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which the amounts are counted.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// What this boost would add, in minor units of `currency`.
    /// </summary>
    [JsonPropertyName("requested")]
    public required long Requested { get; set; }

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
