using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Partner_;

[Serializable]
public record GetCustomerUsageRequest
{
    /// <summary>
    /// The `next` of the page before, as it was answered, for the next page. The first page when left out.
    /// </summary>
    [JsonIgnore]
    public string? Before { get; set; }

    /// <summary>
    /// The first day of the period, in UTC. Left out with `to`, the period is the 30 days that end today.
    /// </summary>
    [JsonIgnore]
    public DateOnly? From { get; set; }

    /// <summary>
    /// How many workspaces to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// The last day of the period, in UTC. The period holds 92 days at most, both ends included.
    /// </summary>
    [JsonIgnore]
    public DateOnly? To { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
