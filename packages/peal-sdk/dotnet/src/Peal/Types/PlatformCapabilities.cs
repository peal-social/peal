using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a post on a platform may hold, as far as Peal checks it before the post goes out. The platform may refuse more.
/// </summary>
[Serializable]
public record PlatformCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What Peal reads of the posts and the account there.
    /// </summary>
    [JsonPropertyName("analytics")]
    public required PlatformCapabilitiesAnalytics Analytics { get; set; }

    /// <summary>
    /// The parts a post may have there after its first. Null when the platform, or this server, takes a post alone: a post with more parts is refused there when it is scheduled (`tooManyParts`).
    /// </summary>
    [JsonPropertyName("followUps")]
    public FollowUpCapabilities? FollowUps { get; set; }

    /// <summary>
    /// What Peal can do to a post once it is live there.
    /// </summary>
    [JsonPropertyName("livePost")]
    public required LivePostCapabilities LivePost { get; set; }

    /// <summary>
    /// What the platform tells about an account, for the options that refer to it. Run one with `channels.lookups.run`.
    /// </summary>
    [JsonPropertyName("lookups")]
    public IEnumerable<LookupDescription> Lookups { get; set; } = new List<LookupDescription>();

    /// <summary>
    /// What a feed post takes of images and videos there.
    /// </summary>
    [JsonPropertyName("media")]
    public required MediaCapabilities Media { get; set; }

    /// <summary>
    /// The fields of a draft's `options` on a channel of this platform, and the rules between them. Both empty where the platform takes no options.
    /// </summary>
    [JsonPropertyName("options")]
    public required PlatformCapabilitiesOptions Options { get; set; }

    /// <summary>
    /// The platform described.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// The poll a post may ask there with its first part. Left out where Peal sends no poll: a post asking one is refused there (`pollNotSupported`).
    /// </summary>
    [JsonPropertyName("poll")]
    public PollCapabilities? Poll { get; set; }

    /// <summary>
    /// The kinds of post whose rules differ from a feed post's there (an Instagram story, a Facebook story or reel), each chosen by the options' `format`. Left out where the platform has none.
    /// </summary>
    [JsonPropertyName("postFormats")]
    public IEnumerable<PostFormatCapabilities>? PostFormats { get; set; }

    /// <summary>
    /// What the platform takes of a post's text.
    /// </summary>
    [JsonPropertyName("text")]
    public required TextCapabilities Text { get; set; }

    /// <summary>
    /// The version of this description, 1 today. It goes up when a field changes meaning or leaves; fields, platforms, lookups and restrictions are added under the same version, so skip what you do not know.
    /// </summary>
    [JsonPropertyName("version")]
    public required int Version { get; set; }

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
