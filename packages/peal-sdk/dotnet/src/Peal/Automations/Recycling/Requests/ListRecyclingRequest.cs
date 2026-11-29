using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record ListRecyclingRequest
{
    /// <summary>
    /// Where the page starts: the `nextCursor` of the page before. The first page when left out.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many rules to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Where a recycling rule is. `active`: it makes posts. `paused`: it makes none until it is set going again. `ended`: it makes no more, and `endedReason` says why.
    /// </summary>
    [JsonIgnore]
    public RecyclingStatus? Status { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
