using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A Discord channel to connect, by its webhook's address, as the channel's settings give it (Integrations, Webhooks, Copy Webhook URL).
/// </summary>
[Serializable]
public record ConnectDiscordChat : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel to reconnect, as `channels.list` answers it. The webhook must post in that channel's Discord channel. Left out, a new chat is connected, or the one the webhook posts in is reconnected.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The webhook's address, `https://discord.com/api/webhooks/&lt;id&gt;/&lt;token&gt;`, 512 characters at most. Peal keeps it encrypted and never shows it again.
    /// </summary>
    [JsonPropertyName("webhookUrl")]
    public required string WebhookUrl { get; set; }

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
