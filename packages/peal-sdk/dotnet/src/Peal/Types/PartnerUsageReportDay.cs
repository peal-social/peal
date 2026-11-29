using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A day (UTC) of a partner's usage, across the workspaces it holds.
/// </summary>
[Serializable]
public record PartnerUsageReportDay : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The day's posts by platform, in the workspaces that still exist.
    /// </summary>
    [JsonPropertyName("byPlatform")]
    public IEnumerable<PlatformPosts> ByPlatform { get; set; } = new List<PlatformPosts>();

    /// <summary>
    /// The channels connected across the partner's home workspace and every workspace it owned at the end of the day. Null for a day the server kept no count of.
    /// </summary>
    [JsonPropertyName("channels")]
    public int? Channels { get; set; }

    /// <summary>
    /// The day, in UTC.
    /// </summary>
    [JsonPropertyName("day")]
    public required DateOnly Day { get; set; }

    /// <summary>
    /// The posts that went out that day, one per channel, in the workspaces that still exist.
    /// </summary>
    [JsonPropertyName("publishedPosts")]
    public required int PublishedPosts { get; set; }

    /// <summary>
    /// The workspaces the partner owned at the end of the day, those offboarded since included. Null for a day without a count.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public int? Workspaces { get; set; }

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
