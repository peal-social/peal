using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record GetLinksRequest
{
    /// <summary>
    /// The short link's id, as `links.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string LinkId { get; set; }

    /// <summary>
    /// The first UTC day to count clicks on, YYYY-MM-DD. The period is at most 92 days, both ends included; the 30 days that end today when left out.
    /// </summary>
    [JsonIgnore]
    public DateOnly? From { get; set; }

    /// <summary>
    /// The last UTC day to count clicks on, YYYY-MM-DD, included.
    /// </summary>
    [JsonIgnore]
    public DateOnly? To { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
