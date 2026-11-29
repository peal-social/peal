using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An ad account's campaigns over a range of days of its calendar, with what each did.
/// </summary>
[Serializable]
public record AdCampaignReport : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ad account the report is about.
    /// </summary>
    [JsonPropertyName("account")]
    public required AdAccount Account { get; set; }

    /// <summary>
    /// The first day the report covers, on the account's calendar (its time zone).
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The account's campaigns, a thousand at most, each with what it did over the days.
    /// </summary>
    [JsonPropertyName("rows")]
    public IEnumerable<AdCampaign> Rows { get; set; } = new List<AdCampaign>();

    /// <summary>
    /// The last day the report covers, included, on the account's calendar.
    /// </summary>
    [JsonPropertyName("to")]
    public required DateOnly To { get; set; }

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
