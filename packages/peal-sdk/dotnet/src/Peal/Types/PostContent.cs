using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a post says: its first part (text, media and the text it has instead on some channels), which is all of most posts, then the parts that follow it and a poll, if any.
/// </summary>
[Serializable]
public record PostContent : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The parts after the first, in order, 24 at most: a thread or comments, depending on the platform. Left out, there are none; Peal always answers it. A post with parts is refused when it is scheduled on a platform that takes a post alone (`tooManyParts`). On Facebook Pages, Instagram, LinkedIn pages and YouTube, the one part after the first is a first comment, which the account posts under its post once it is live.
    /// </summary>
    [JsonPropertyName("followUps")]
    public IEnumerable<PostPart>? FollowUps { get; set; }

    /// <summary>
    /// The images and videos it shows, in order, 20 at most, each file once.
    /// </summary>
    [JsonPropertyName("media")]
    public IEnumerable<MediaAttachment> Media { get; set; } = new List<MediaAttachment>();

    /// <summary>
    /// The text, and optionally the media, it has instead on some of its channels, one override per channel at most.
    /// </summary>
    [JsonPropertyName("overrides")]
    public IEnumerable<TextOverride> Overrides { get; set; } = new List<TextOverride>();

    /// <summary>
    /// A poll asked with the first part, on the platforms that take one. Left out or null, there is none; Peal answers it only on a post that has one.
    /// </summary>
    [JsonPropertyName("poll")]
    public Poll? Poll { get; set; }

    /// <summary>
    /// Its text, 65536 characters at most: plain text, with mentions and hashtags written as text. Each platform's own limit is checked when the post is scheduled.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
