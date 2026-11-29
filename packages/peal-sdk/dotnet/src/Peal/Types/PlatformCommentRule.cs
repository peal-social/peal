using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a comment rule can carry on a platform, on this server, before any channel's own standing. A channel there may still need to be connected again, or, for the private message, its messages turned on, and an Instagram account connected through Meta's unified login sends none.
/// </summary>
[Serializable]
public record PlatformCommentRule : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// Whether a rule sends its private reply there.
    /// </summary>
    [JsonPropertyName("privateReply")]
    public required PlatformCommentRulePrivate PrivateReply { get; set; }

    /// <summary>
    /// Whether a rule answers there.
    /// </summary>
    [JsonPropertyName("reply")]
    public required PlatformCommentRuleReply Reply { get; set; }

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
