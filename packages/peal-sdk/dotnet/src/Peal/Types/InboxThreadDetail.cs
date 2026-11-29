using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A thread whole: its comments, the replies sent from Peal, and what its channel can do.
/// </summary>
[Serializable]
public record InboxThreadDetail : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the thread's channel can do about its comments.
    /// </summary>
    [JsonPropertyName("abilities")]
    public required InboxAbilities Abilities { get; set; }

    /// <summary>
    /// The thread's comments, oldest first.
    /// </summary>
    [JsonPropertyName("comments")]
    public IEnumerable<InboxComment> Comments { get; set; } = new List<InboxComment>();

    /// <summary>
    /// The channel's platform. Null once the channel was disconnected.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

    /// <summary>
    /// The replies sent from Peal, oldest first.
    /// </summary>
    [JsonPropertyName("replies")]
    public IEnumerable<InboxReply> Replies { get; set; } = new List<InboxReply>();

    /// <summary>
    /// The thread.
    /// </summary>
    [JsonPropertyName("thread")]
    public required InboxThread Thread { get; set; }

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
