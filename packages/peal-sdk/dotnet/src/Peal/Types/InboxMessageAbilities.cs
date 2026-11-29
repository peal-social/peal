using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a channel can do with its direct messages: read its conversations, and answer one.
/// </summary>
[Serializable]
public record InboxMessageAbilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether Peal can read the channel's conversations.
    /// </summary>
    [JsonPropertyName("read")]
    public required InboxAbilityStanding Read { get; set; }

    /// <summary>
    /// Whether the account can answer a conversation from Peal.
    /// </summary>
    [JsonPropertyName("send")]
    public required InboxAbilityStanding Send { get; set; }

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
