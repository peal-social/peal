using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post on one of its channels, called a target: its status there, its parts, and how it went.
/// </summary>
[Serializable]
public record PostTarget : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// True when someone took the channel off the post before it went out (`posts.removeTarget`): the target is `cancelled`, and the post goes out on its other channels. Left out otherwise.
    /// </summary>
    [JsonPropertyName("dropped")]
    public bool? Dropped { get; set; }

    /// <summary>
    /// When Peal last replaced the text of one of its parts on the platform, at someone's request (`posts.editTarget`), in UTC (ISO 8601). Null until then.
    /// </summary>
    [JsonPropertyName("editedAt")]
    public DateTime? EditedAt { get; set; }

    /// <summary>
    /// Why it failed. Null unless its status is `failed`.
    /// </summary>
    [JsonPropertyName("failureReason")]
    public FailureReason? FailureReason { get; set; }

    /// <summary>
    /// The target's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// True when it went live private on the platform, although asked to show it to more people (YouTube). Left out otherwise.
    /// </summary>
    [JsonPropertyName("keptPrivate")]
    public bool? KeptPrivate { get; set; }

    /// <summary>
    /// What the post says that only the channel's platform knows, such as a YouTube title. Null on platforms that take none, or while a draft has none yet.
    /// </summary>
    [JsonPropertyName("options")]
    public TargetOptions? Options { get; set; }

    /// <summary>
    /// Its parts on the channel, and those that are live.
    /// </summary>
    [JsonPropertyName("parts")]
    public required TargetParts Parts { get; set; }

    /// <summary>
    /// True when a member published it without the parts that did not go out after its first, such as a first comment (`posts.leaveOutRest`): it is the parts in `parts.live`. Left out otherwise.
    /// </summary>
    [JsonPropertyName("partsLeftOut")]
    public bool? PartsLeftOut { get; set; }

    /// <summary>
    /// Its address on the platform, its first part's, once the target is published. Null when neither the platform nor the member who confirmed it gave one.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// When it went live, in UTC (ISO 8601). Null until it has.
    /// </summary>
    [JsonPropertyName("publishedAt")]
    public DateTime? PublishedAt { get; set; }

    /// <summary>
    /// When Peal deleted every part of it from the platform, at someone's request (`posts.unpublishTarget`), in UTC (ISO 8601). The target stays `published`, as it did go out, and keeps its permalink as a record. Null while it is there.
    /// </summary>
    [JsonPropertyName("removedAt")]
    public DateTime? RemovedAt { get; set; }

    /// <summary>
    /// How many times it was sent: 1, and one more for each repost.
    /// </summary>
    [JsonPropertyName("round")]
    public required int Round { get; set; }

    /// <summary>
    /// Where the post is on this channel.
    /// </summary>
    [JsonPropertyName("status")]
    public required PostTargetStatus Status { get; set; }

    /// <summary>
    /// True when it went live without the thumbnail its options named, because the channel may not set custom thumbnails or the platform refused the image (YouTube). Left out otherwise.
    /// </summary>
    [JsonPropertyName("thumbnailNotSet")]
    public bool? ThumbnailNotSet { get; set; }

    /// <summary>
    /// Why Peal cannot tell whether it went out. Null unless its status is `unconfirmed`.
    /// </summary>
    [JsonPropertyName("unconfirmedReason")]
    public UnconfirmedReason? UnconfirmedReason { get; set; }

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
