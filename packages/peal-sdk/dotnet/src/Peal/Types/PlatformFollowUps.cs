using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a follow-up rule can carry on a platform, on this server, kind by kind. A channel there may still need to be connected again (a Bluesky repost), or take a shorter comment.
/// </summary>
[Serializable]
public record PlatformFollowUps : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether a rule's comment can go out on the platform, or why not.
    /// </summary>
    [JsonPropertyName("comment")]
    public required PlatformFollowUpComment Comment { get; set; }

    /// <summary>
    /// The platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// Whether a rule's repost can go out on the platform, or why not.
    /// </summary>
    [JsonPropertyName("repost")]
    public required PlatformFollowUpRepost Repost { get; set; }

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
