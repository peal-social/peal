using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A draft as a member writes it: what it says, the channels it is for so far, and the options it has on some of them. Its text, media and options are checked against each platform's rules when it is scheduled.
/// </summary>
[Serializable]
public record PostDraft : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the channels it is for so far, as `channels.list` answers them. May be empty.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// The channel sets it goes to as well, each named by its id or its name, whatever its case: their connected channels, with the options each set keeps for them where the post gives none.
    /// </summary>
    [JsonPropertyName("channelSets")]
    public IEnumerable<string>? ChannelSets { get; set; }

    /// <summary>
    /// What it says.
    /// </summary>
    [JsonPropertyName("content")]
    public required PostContent Content { get; set; }

    /// <summary>
    /// True to put each channel's default signature under its text: the workspace's under the post's text, and a platform's or a channel's own under the text that channel has instead. A signature is never added under a text that already ends with it.
    /// </summary>
    [JsonPropertyName("defaultSignatures")]
    public bool? DefaultSignatures { get; set; }

    /// <summary>
    /// The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options. Left out, none: an update replaces them all.
    /// </summary>
    [JsonPropertyName("options")]
    public IEnumerable<ChannelOptions>? Options { get; set; }

    /// <summary>
    /// True to send its links shortened, where the server has short links (`links.status`): each link written with http:// or https:// and longer than a short address goes out as one, per channel. The text kept stays as written; Pinterest, Instagram and TikTok get links as written, as does a link to a channel's own platform, and an edit of a live post sends the text as written. False sends them as written. Left out, a new draft takes the workspace's default (`byDefault`) when it is made, and keeps it; an update keeps the draft's own.
    /// </summary>
    [JsonPropertyName("shortenLinks")]
    public bool? ShortenLinks { get; set; }

    /// <summary>
    /// The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
    /// </summary>
    [JsonPropertyName("signatureId")]
    public string? SignatureId { get; set; }

    /// <summary>
    /// The ids of the workspace's tags to file it under, 10 at most, each once. Left out, a new draft has none and an update keeps those the draft has.
    /// </summary>
    [JsonPropertyName("tagIds")]
    public IEnumerable<string>? TagIds { get; set; }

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
