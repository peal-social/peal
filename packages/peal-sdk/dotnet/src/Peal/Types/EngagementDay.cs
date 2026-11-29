using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a range's posts gained on one of its days: likes, reposts, replies and quotes. A count can go down, when people take a like back.
/// </summary>
[Serializable]
public record EngagementDay : IJsonOnDeserialized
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
    /// The replies the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("replies")]
    public required int Replies { get; set; }

    /// <summary>
    /// The reposts the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("reposts")]
    public required int Reposts { get; set; }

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
