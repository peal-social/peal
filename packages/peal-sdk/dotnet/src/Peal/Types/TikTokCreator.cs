using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A TikTok creator's posting settings, fresh from TikTok, which a client shows before a post as TikTok's content sharing guidelines ask.
/// </summary>
[Serializable]
public record TikTokCreator : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The address of the creator's avatar on TikTok. Null when TikTok gives none.
    /// </summary>
    [JsonPropertyName("avatarUrl")]
    public string? AvatarUrl { get; set; }

    /// <summary>
    /// Whether comments are off in the creator's settings: show the box off, greyed.
    /// </summary>
    [JsonPropertyName("commentDisabled")]
    public required bool CommentDisabled { get; set; }

    /// <summary>
    /// Whether Duets are off, as on every private account. Photo posts have none.
    /// </summary>
    [JsonPropertyName("duetDisabled")]
    public required bool DuetDisabled { get; set; }

    /// <summary>
    /// The longest video the creator may post, in milliseconds. Null when TikTok does not say.
    /// </summary>
    [JsonPropertyName("maxVideoDurationMs")]
    public int? MaxVideoDurationMs { get; set; }

    /// <summary>
    /// The creator's nickname, which the post goes out as.
    /// </summary>
    [JsonPropertyName("nickname")]
    public required string Nickname { get; set; }

    /// <summary>
    /// The audiences the account offers. There is no default: the creator picks one.
    /// </summary>
    [JsonPropertyName("privacyLevels")]
    public IEnumerable<TikTokPrivacyLevel> PrivacyLevels { get; set; } =
        new List<TikTokPrivacyLevel>();

    /// <summary>
    /// Whether Stitches are off, as on every private account. Photo posts have none.
    /// </summary>
    [JsonPropertyName("stitchDisabled")]
    public required bool StitchDisabled { get; set; }

    /// <summary>
    /// The creator's username on TikTok.
    /// </summary>
    [JsonPropertyName("username")]
    public required string Username { get; set; }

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
