using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Workspace;

[Serializable]
public record GetUsageRequest
{
    /// <summary>
    /// The first day of the period, in UTC. Left out with `to`, the period is the 30 days that end today.
    /// </summary>
    [JsonIgnore]
    public DateOnly? From { get; set; }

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
