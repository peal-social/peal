using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ExportAnalyticsRequest
{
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

    /// <summary>
    /// How the file is written: `csv` (the default), RFC 4180 with a header line first, or `json`, one JSON object a line.
    /// </summary>
    [JsonIgnore]
    public AnalyticsExportFormat? Format { get; set; }

    /// <summary>
    /// What the file lists: `posts`, each post published in the range on each channel with its latest counts; `accounts`, each channel's account day by day.
    /// </summary>
    [JsonIgnore]
    public required AnalyticsExportKind Kind { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
