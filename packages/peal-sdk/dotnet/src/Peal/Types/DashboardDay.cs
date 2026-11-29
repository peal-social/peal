using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One day of a dashboard: what the range's posts gained (a count can go down), the followers of the channels Peal had read by then, added up, and the views and reach the platforms counted for the accounts that day (a UTC day), null where none tells them.
/// </summary>
[Serializable]
public record DashboardDay : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The day, on the range's calendar.
    /// </summary>
    [JsonPropertyName("date")]
    public required DateOnly Date { get; set; }

    /// <summary>
    /// The followers of the channels Peal had read by then, added up; null where it had read none.
    /// </summary>
    [JsonPropertyName("followers")]
    public int? Followers { get; set; }

    /// <summary>
    /// The likes the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// The quotes the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("quotes")]
    public required int Quotes { get; set; }

    /// <summary>
    /// The reach the platforms counted for the accounts that UTC day; null where no platform tells it.
    /// </summary>
    [JsonPropertyName("reach")]
    public int? Reach { get; set; }

    /// <summary>
    /// The replies the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("replies")]
    public required int Replies { get; set; }

    /// <summary>
    /// The reposts the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("reposts")]
    public required int Reposts { get; set; }

    /// <summary>
    /// The views the platforms counted for the accounts that UTC day; null where no platform tells it.
    /// </summary>
    [JsonPropertyName("views")]
    public int? Views { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
