using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A Telegram channel or group to connect, by the member's own bot, made with Telegram's bot for making bots, and the chat it posts in.
/// </summary>
[Serializable]
public record ConnectTelegramChat : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The token of the member's own bot, 128 characters at most. Peal keeps it encrypted and never shows it again.
    /// </summary>
    [JsonPropertyName("botToken")]
    public required string BotToken { get; set; }

    /// <summary>
    /// The chat the bot posts in: its public name (`@name`), or its id (a channel's or a supergroup's starts with -100). 128 characters at most.
    /// </summary>
    [JsonPropertyName("chat")]
    public required string Chat { get; set; }

    /// <summary>
    /// The id of the channel to reconnect, as `channels.list` answers it. The bot must reach that channel's chat again. Left out, a new chat is connected, or the same chat is reconnected.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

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
