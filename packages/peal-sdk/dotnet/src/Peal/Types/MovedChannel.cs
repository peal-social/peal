using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A channel moved, and what it left behind.
/// </summary>
[Serializable]
public record MovedChannel : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channel in the workspace it went to, under its new id.
    /// </summary>
    [JsonPropertyName("channel")]
    public required Channel Channel { get; set; }

    /// <summary>
    /// How many posts of the workspace it left still had it to go out on (awaiting approval, scheduled or being published). They fail there for this channel, as for a disconnected one, unless changed.
    /// </summary>
    [JsonPropertyName("postsLeft")]
    public required int PostsLeft { get; set; }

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
