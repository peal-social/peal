using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The ad account has `boosts` boosts that run, may run or are being made, or, for a disconnection, are paused: they are stopped before the account is disconnected or its spending turned off, so nothing spends that Peal no longer follows.
/// </summary>
[Serializable]
public record AdAccountBusyEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `AdAccountBusy`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required AdAccountBusyEncodedTag Tag { get; set; }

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
    /// How many boosts of the ad account run, may run or are being made, or, for a disconnection, are paused. Stop them first.
    /// </summary>
    [JsonPropertyName("boosts")]
    public required int Boosts { get; set; }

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
