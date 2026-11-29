using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Bluesky account: its record's text is the post's text. Who may reply is the thread's; the others apply to every part. Scheduling needs none of them; `replies` `limited` needs one of `replyFollowers`, `replyFollowing` and `replyMentioned`, and the two gates (`replies`, `disableQuotes`) a channel connected since Peal asks for their scopes.
/// </summary>
[Serializable]
public record BlueskyOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Labels the media of each part that has any.
    /// </summary>
    [JsonPropertyName("contentLabel")]
    public BlueskyContentLabel? ContentLabel { get; set; }

    /// <summary>
    /// Keeps each part from being quoted. False when left out. Needs the channel to have granted its scope.
    /// </summary>
    [JsonPropertyName("disableQuotes")]
    public bool? DisableQuotes { get; set; }

    /// <summary>
    /// The languages of the text: 3 BCP 47 tags at most, as "en" or "pt-BR".
    /// </summary>
    [JsonPropertyName("languages")]
    public IEnumerable<string>? Languages { get; set; }

    /// <summary>
    /// Who may reply to the thread. `everyone` when left out; any other value needs the channel to have granted its scope.
    /// </summary>
    [JsonPropertyName("replies")]
    public BlueskyReplies? Replies { get; set; }

    /// <summary>
    /// With `replies` `limited`: the author's followers may reply.
    /// </summary>
    [JsonPropertyName("replyFollowers")]
    public bool? ReplyFollowers { get; set; }

    /// <summary>
    /// With `replies` `limited`: the accounts the author follows may reply.
    /// </summary>
    [JsonPropertyName("replyFollowing")]
    public bool? ReplyFollowing { get; set; }

    /// <summary>
    /// With `replies` `limited`: the accounts the post mentions may reply.
    /// </summary>
    [JsonPropertyName("replyMentioned")]
    public bool? ReplyMentioned { get; set; }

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
