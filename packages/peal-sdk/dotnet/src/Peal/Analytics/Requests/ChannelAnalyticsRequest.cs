using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ChannelAnalyticsRequest
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
    /// </summary>
    [JsonIgnore]
    public string? Days { get; set; }

    /// <summary>
    /// The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
    /// </summary>
    [JsonIgnore]
    public DateOnly? From { get; set; }

    /// <summary>
    /// The IANA time zone the days run in, such as Europe/Paris.
    /// </summary>
    [JsonIgnore]
    public required string TimeZone { get; set; }

    /// <summary>
    /// The range's last day, YYYY-MM-DD, included.
    /// </summary>
    [JsonIgnore]
    public DateOnly? To { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
