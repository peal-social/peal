using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ListAdsAdsRequest
{
    /// <summary>
    /// The ad account's id in Peal, as `listAccounts` answers it.
    /// </summary>
    [JsonIgnore]
    public required string AccountId { get; set; }

    /// <summary>
    /// The first day, YYYY-MM-DD on the account's calendar. With `to`, at most 366 days, both included; the last 30 days when left out.
    /// </summary>
    [JsonIgnore]
    public DateOnly? From { get; set; }

    /// <summary>
    /// The last day, YYYY-MM-DD on the account's calendar, included.
    /// </summary>
    [JsonIgnore]
    public DateOnly? To { get; set; }

    /// <summary>
    /// Only the ads of this campaign: its id at the network, as `listCampaigns` answers it (`externalId`).
    /// </summary>
    [JsonIgnore]
    public string? CampaignId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
