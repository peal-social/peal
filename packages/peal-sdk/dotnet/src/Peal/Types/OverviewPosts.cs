using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A workspace's posts that need someone, counted.
/// </summary>
[Serializable]
public record OverviewPosts : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many posts wait for an approval.
    /// </summary>
    [JsonPropertyName("awaitingApproval")]
    public required int AwaitingApproval { get; set; }

    /// <summary>
    /// How many posts finished in the last 7 days with a channel that failed (the outcomes `failed` and `partiallyPublished`).
    /// </summary>
    [JsonPropertyName("failedLast7Days")]
    public required int FailedLast7Days { get; set; }

    /// <summary>
    /// Whether the caller may approve the posts that wait.
    /// </summary>
    [JsonPropertyName("mayApprove")]
    public required bool MayApprove { get; set; }

    /// <summary>
    /// How many posts go out in the next 7 days.
    /// </summary>
    [JsonPropertyName("scheduledNext7Days")]
    public required int ScheduledNext7Days { get; set; }

    /// <summary>
    /// How many posts finished in the last 7 days with a channel that may have them live and must be checked (the outcome `unconfirmed`).
    /// </summary>
    [JsonPropertyName("unconfirmedLast7Days")]
    public required int UnconfirmedLast7Days { get; set; }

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
