using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ArticleViolationTooManyTerms : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The field at fault: `categories` or `tags`.
    /// </summary>
    [JsonPropertyName("field")]
    public required ArticleViolationTooManyTermsField Field { get; set; }

    /// <summary>
    /// The most names the site takes in that field.
    /// </summary>
    [JsonPropertyName("maximum")]
    public required int Maximum { get; set; }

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
