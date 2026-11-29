using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One day of a channel: its account as Peal read it that UTC day (followers, the accounts it follows, its posts), the views and reach its platform counted for the day, and what the channel's posts published in the range gained.
/// </summary>
[Serializable]
public record ChannelDay : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The day: a UTC day, written under the range's calendar day of the same name.
    /// </summary>
    [JsonPropertyName("date")]
    public required DateOnly Date { get; set; }

    /// <summary>
    /// The account's followers, as read that day; null where the platform gives none, or on a day Peal read nothing.
    /// </summary>
    [JsonPropertyName("followers")]
    public int? Followers { get; set; }

    /// <summary>
    /// How many accounts the account follows, as read that day; null where the platform gives none, or on a day Peal read nothing.
    /// </summary>
    [JsonPropertyName("following")]
    public int? Following { get; set; }

    /// <summary>
    /// The likes the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// The account's posts, as read that day; null where the platform gives none, or on a day Peal read nothing.
    /// </summary>
    [JsonPropertyName("posts")]
    public int? Posts { get; set; }

    /// <summary>
    /// The quotes the range's posts gained that day; negative when more were taken back.
    /// </summary>
    [JsonPropertyName("quotes")]
    public required int Quotes { get; set; }

    /// <summary>
    /// The reach the platform counted for the day; null where the platform gives none, or on a day Peal read nothing.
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
    /// The views the platform counted for the day; null where the platform gives none, or on a day Peal read nothing.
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
