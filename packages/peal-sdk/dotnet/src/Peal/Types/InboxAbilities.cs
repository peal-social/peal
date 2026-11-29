using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Each inbox ability's standing on one channel.
/// </summary>
[Serializable]
public record InboxAbilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the account can delete someone else's comment.
    /// </summary>
    [JsonPropertyName("delete")]
    public required InboxAbilityStanding Delete { get; set; }

    /// <summary>
    /// Whether the account can hide a comment under its own post.
    /// </summary>
    [JsonPropertyName("hide")]
    public required InboxAbilityStanding Hide { get; set; }

    /// <summary>
    /// Whether the account can like a comment.
    /// </summary>
    [JsonPropertyName("like")]
    public required InboxAbilityStanding Like { get; set; }

    /// <summary>
    /// Whether the account can send a comment's author its one private message: on Instagram and Facebook Pages, where the server reads the platform's direct messages and the workspace turned the channel's on.
    /// </summary>
    [JsonPropertyName("privateReply")]
    public required InboxAbilityStanding PrivateReply { get; set; }

    /// <summary>
    /// Whether Peal can read the comments under the channel's posts.
    /// </summary>
    [JsonPropertyName("read")]
    public required InboxAbilityStanding Read { get; set; }

    /// <summary>
    /// Whether the account can answer a comment in public.
    /// </summary>
    [JsonPropertyName("reply")]
    public required InboxAbilityStanding Reply { get; set; }

    /// <summary>
    /// Whether the account can delete from the platform a reply sent from Peal.
    /// </summary>
    [JsonPropertyName("withdraw")]
    public required InboxAbilityStanding Withdraw { get; set; }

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
