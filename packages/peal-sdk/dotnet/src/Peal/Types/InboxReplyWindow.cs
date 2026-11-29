using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Whether the platform still lets the account answer a conversation, and until when.
/// </summary>
[Serializable]
public record InboxReplyWindow : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Until when the account may answer, in UTC (ISO 8601): on Messenger and Instagram, 24 hours after the person's last message, less a minute. Null on Mastodon and Bluesky, which set no window.
    /// </summary>
    [JsonPropertyName("closesAt")]
    public DateTime? ClosesAt { get; set; }

    /// <summary>
    /// Whether the account may answer now. A conversation nobody else wrote in is never open.
    /// </summary>
    [JsonPropertyName("open")]
    public required bool Open { get; set; }

    /// <summary>
    /// Until when a member signed in to Peal's web app in person may answer past `closesAt`, with Meta's Human Agent tag, in UTC (ISO 8601): 7 days after the person's last message, less a minute, on Messenger and Instagram where the server's Meta app holds that feature. An API key, an application (MCP, the command line), staff acting as a member and a rule never may. Null where there is no such window.
    /// </summary>
    [JsonPropertyName("personClosesAt")]
    public DateTime? PersonClosesAt { get; set; }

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
