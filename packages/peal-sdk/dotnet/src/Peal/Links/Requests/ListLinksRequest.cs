using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ListLinksRequest
{
    /// <summary>
    /// Only the short links of this channel: its id.
    /// </summary>
    [JsonIgnore]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The `nextCursor` of the page before, for the next page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// The first UTC day to count clicks on, YYYY-MM-DD. The period is at most 92 days, both ends included; the 30 days that end today when left out.
    /// </summary>
    [JsonIgnore]
    public DateOnly? From { get; set; }

    /// <summary>
    /// How many links to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only the short links of this post: its id.
    /// </summary>
    [JsonIgnore]
    public string? PostId { get; set; }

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
