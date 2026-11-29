using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record BestTimesAnalyticsRequest
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// How many days ending today to read: 30, 90 or 180. 90 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Days { get; set; }

    /// <summary>
    /// The IANA time zone the days run in, such as Europe/Paris.
    /// </summary>
    [JsonIgnore]
    public required string TimeZone { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
