using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What the new thread is about: the post on one channel, or some words of its text there. Leave it out for a comment on the whole post, and for an answer.
/// </summary>
[Serializable]
public record NewCommentAnchor : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of one of the post's channels, whose version of the post the thread is about.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// Some words of the post's text on the channel. Leave it out for a thread about the post on that channel as a whole.
    /// </summary>
    [JsonPropertyName("selection")]
    public NewCommentAnchorSelection? Selection { get; set; }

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
