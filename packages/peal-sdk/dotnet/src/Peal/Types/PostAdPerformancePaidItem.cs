using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostAdPerformancePaidItem : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ad account the ads are on.
    /// </summary>
    [JsonPropertyName("account")]
    public required AdAccount Account { get; set; }

    /// <summary>
    /// How many of the account's ads promote the post.
    /// </summary>
    [JsonPropertyName("ads")]
    public required int Ads { get; set; }

    /// <summary>
    /// What those ads did, in the account's currency.
    /// </summary>
    [JsonPropertyName("totals")]
    public required PaidTotals Totals { get; set; }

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
