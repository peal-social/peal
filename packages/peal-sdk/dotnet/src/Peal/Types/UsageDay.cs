using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A day (UTC) of a workspace's usage: what it held when the daily snapshot ran, shortly after the day ended (00:11 UTC, or up to 12 hours later), and what happened that day. What the snapshot counts is null for a day the server took no snapshot of.
/// </summary>
[Serializable]
public record UsageDay : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The images the writing assistant made with the server's model that day, counted on a server that bills (0 elsewhere). A workspace's own image provider is not counted.
    /// </summary>
    [JsonPropertyName("assistantImages")]
    public required int AssistantImages { get; set; }

    /// <summary>
    /// The requests sent to the writing assistant that day, as the daily snapshot copied them. Null for a day without a snapshot, today's included.
    /// </summary>
    [JsonPropertyName("assistantRequests")]
    public int? AssistantRequests { get; set; }

    /// <summary>
    /// For the workspace that bills its billing account, on a server that bills per account: the accounts the day bills, the most connected at once that day across the account's workspaces (0 on the 31st, which is free). Null for any other workspace, and for a day not counted.
    /// </summary>
    [JsonPropertyName("billableAccounts")]
    public int? BillableAccounts { get; set; }

    /// <summary>
    /// The day's posts, by platform.
    /// </summary>
    [JsonPropertyName("byPlatform")]
    public IEnumerable<PlatformPosts> ByPlatform { get; set; } = new List<PlatformPosts>();

    /// <summary>
    /// The channels the workspace itself had connected when the day's snapshot ran. Null for a day without a snapshot.
    /// </summary>
    [JsonPropertyName("channels")]
    public int? Channels { get; set; }

    /// <summary>
    /// The day, in UTC.
    /// </summary>
    [JsonPropertyName("day")]
    public required DateOnly Day { get; set; }

    /// <summary>
    /// The bytes of media stored when the day's snapshot ran. Null for a day without a snapshot.
    /// </summary>
    [JsonPropertyName("mediaStorage")]
    public long? MediaStorage { get; set; }

    /// <summary>
    /// The workspace's members when the day's snapshot ran. Null for a day without a snapshot.
    /// </summary>
    [JsonPropertyName("members")]
    public int? Members { get; set; }

    /// <summary>
    /// The inbox messages the workspace sent that day, comment replies included, counted on a server that bills (0 elsewhere). A message that never went out is not counted.
    /// </summary>
    [JsonPropertyName("outboundMessages")]
    public required int OutboundMessages { get; set; }

    /// <summary>
    /// The posts that went out that day, one per channel. A thread is one.
    /// </summary>
    [JsonPropertyName("publishedPosts")]
    public required int PublishedPosts { get; set; }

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
