using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record CalendarPostsRequest
{
    /// <summary>
    /// The start of the range, included, in UTC (ISO 8601). At most 62 days before `to`.
    /// </summary>
    [JsonIgnore]
    public required DateTime From { get; set; }

    /// <summary>
    /// The end of the range, excluded, in UTC (ISO 8601). After `from`, 62 days at most.
    /// </summary>
    [JsonIgnore]
    public required DateTime To { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
