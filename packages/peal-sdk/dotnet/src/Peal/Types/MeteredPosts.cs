using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A month's posts on a platform that bills the server for each post, and how many of them held a link.
/// </summary>
[Serializable]
public record MeteredPosts : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The month, as its first day (UTC).
    /// </summary>
    [JsonPropertyName("month")]
    public required DateOnly Month { get; set; }

    /// <summary>
    /// The platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// How many posts went out on it that month.
    /// </summary>
    [JsonPropertyName("posts")]
    public required int Posts { get; set; }

    /// <summary>
    /// How many of them held a link.
    /// </summary>
    [JsonPropertyName("postsWithLinks")]
    public required int PostsWithLinks { get; set; }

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
