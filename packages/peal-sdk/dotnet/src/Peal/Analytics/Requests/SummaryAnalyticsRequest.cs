using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record SummaryAnalyticsRequest
{
    /// <summary>
    /// The range's first day, YYYY-MM-DD: at most 366 days before `to`, both included.
    /// </summary>
    [JsonIgnore]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The IANA time zone the days run in, such as Europe/Paris.
    /// </summary>
    [JsonIgnore]
    public required string TimeZone { get; set; }

    /// <summary>
    /// The range's last day, YYYY-MM-DD, included.
    /// </summary>
    [JsonIgnore]
    public required DateOnly To { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
