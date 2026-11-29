using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Discord channel, on every part of a thread. Scheduling needs none of them; a forum channel needs a thread name.
/// </summary>
[Serializable]
public record DiscordOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Notifies whoever the text mentions: people, roles and `@everyone`. Left out, the message notifies nobody it mentions.
    /// </summary>
    [JsonPropertyName("mentions")]
    public bool? Mentions { get; set; }

    /// <summary>
    /// Sends the message without a notification.
    /// </summary>
    [JsonPropertyName("silent")]
    public bool? Silent { get; set; }

    /// <summary>
    /// Shows no embed for the text's links.
    /// </summary>
    [JsonPropertyName("suppressEmbeds")]
    public bool? SuppressEmbeds { get; set; }

    /// <summary>
    /// The title of the forum post the first part opens: one line of 1 to 100 characters. A forum or media channel needs it; any other channel refuses it.
    /// </summary>
    [JsonPropertyName("threadName")]
    public string? ThreadName { get; set; }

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
