using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A page of posts, in the order asked.
/// </summary>
[Serializable]
public record PostPage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channels the page's posts go to that are still connected, with their platforms, so a client names each target without another call.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<PostChannel> Channels { get; set; } = new List<PostChannel>();

    /// <summary>
    /// The posts of the page, in the order asked.
    /// </summary>
    [JsonPropertyName("items")]
    public IEnumerable<Post> Items { get; set; } = new List<Post>();

    /// <summary>
    /// The cursor of the next page, to send as `cursor`. Null on the last page.
    /// </summary>
    [JsonPropertyName("nextCursor")]
    public string? NextCursor { get; set; }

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
